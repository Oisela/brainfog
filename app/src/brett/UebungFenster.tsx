import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { bytesZuBase64 } from "../api";
import { explorerApi } from "../explorer/api";
import { Vorschau } from "./Kapitelwahl";
import { Text } from "./karten";
import { lektionApi, lektionFenster, type LektionVorbereitet, type LektionWo } from "./lektion";
import { alleDateien, art, geplant, LiveAktionsListe, name, Schritt, useVorbereiten, Wahl } from "./LektionFenster";
import { ProbeLaeufer } from "./kacheln/Erklaer";
import { KettenZeichen } from "./KettenZeichen";
import { uebungApi, stillerModus, useStillerModus } from "./uebung";
import { ketteApi, ketteStore, OHNE_BRETT, OHNE_BRETT_EN, type KettenThema } from "./uebung-kette";
import { haengtAb, machtGerade, modellKurz, THEORIE_GESAMT_AB_MIN, THEORIE_STILLE_AB_S } from "./warten";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { leseAppSprache, pl, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { hashFuer } from "../einstellungen/seiten";
import { useNavigation } from "../layout/navigation";
import { enthaelt, normalisiere } from "../lernen/liste";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { LektionModellwahl, type LektionModell } from "../tutor/frei/modellwahl.platz";
import type { LektionQuelle } from "../../../typen/LektionQuelle";
import type { UebungWunsch } from "../../../typen/UebungWunsch";
import "./lektion.css";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import "./uebung-kette.css";

const DAVOR_DE: ["nein" | "ja", string][] = [
  ["nein", "▶ Direkt zur Aufgabe"],
  ["ja", "📖 Erst kurz die Theorie dazu"],
];
const DAVOR_EN: ["nein" | "ja", string][] = [
  ["nein", "▶ Straight to the task"],
  ["ja", "📖 Brief theory first"],
];
const RECHNEN_DE: ["ja" | "nein", string][] = [
  ["ja", "✍ Ich rechne, der Tutor hilft"],
  ["nein", "👁 Der Tutor rechnet vor"],
];
const RECHNEN_EN: ["ja" | "nein", string][] = [
  ["ja", "✍ I solve, the tutor helps"],
  ["nein", "👁 The tutor walks through it"],
];
const SCHREIBORT_DE: ["papier" | "app", string][] = [
  ["papier", "📄 Auf Papier / Extern (HTML-Lösungsblatt)"],
  ["app", "✍ In der App (A4-Schreibblatt)"],
];
const SCHREIBORT_EN: ["papier" | "app", string][] = [
  ["papier", "📄 On paper / external (HTML solution sheet)"],
  ["app", "✍ In the app (A4 writing sheet)"],
];

/** What the two kinds of exercise are, in a line under the head. */
const ERKLAERT_DE = {
  blatt: "Du rechnest die Aufgaben eines Blatts, der Tutor begleitet dich.",
  kette: "Ohne Blatt: Du übst ein Thema in drei Stufen, der Tutor stellt die Aufgaben.",
};
const ERKLAERT_EN = {
  blatt: "You solve the tasks on a sheet while the tutor guides you.",
  kette: "Without a sheet: you practice a topic in three stages, and the tutor gives the tasks.",
};

/** 7. 12.: the way of each kind as three small pictures with arrows, so it reads at a glance. */
const WEG_DE: Record<"blatt" | "kette", [SymbolName, string][]> = {
  blatt: [
    ["aufgaben", "Blatt wählen"],
    ["stift", "Du rechnest"],
    ["tutor", "Tutor hilft"],
  ],
  kette: [
    ["formel", "1. Formel"],
    ["ziel", "2. Ansatz"],
    ["aufgaben", "3. Neue Aufgabe"],
  ],
};
const WEG_EN: Record<"blatt" | "kette", [SymbolName, string][]> = {
  blatt: [
    ["aufgaben", "Pick sheet"],
    ["stift", "You solve"],
    ["tutor", "Tutor helps"],
  ],
  kette: [
    ["formel", "1. Formula"],
    ["ziel", "2. Approach"],
    ["aufgaben", "3. New task"],
  ],
};

function Weg({ modus }: { modus: "blatt" | "kette" }) {
  const [sprache] = useAppSprache();
  const weg = sprache === "en" ? WEG_EN : WEG_DE;
  return (
    <ol className="uebung-weg" aria-label={uebersetze(sprache, "So läuft es", "How it works")}>
      {weg[modus].map(([bild, text]) => (
        <li key={text}>
          <SymbolBild name={bild} groesse={26} />
          <span>{text}</span>
        </li>
      ))}
    </ol>
  );
}

const anzahl = (n: number, sprache: AppSprache = leseAppSprache()) =>
  pl(sprache, n, "1 Aufgabe", `${n} Aufgaben`, "1 task", `${n} tasks`);
const istUebungsdatei = (q: LektionQuelle) => q.dateiart === "uebungsblatt" || q.dateiart === "altpruefung";
const istKeinBlatt = (q: LektionQuelle | undefined) => !!q?.dateiart && !istUebungsdatei(q);
const MAX_VORSCHAU_ZEICHEN = 4000;
const BLATT_VORSCHAU_BREITE = 400;

const bildMime = (pfad: string) => {
  const ext = pfad.toLowerCase().split(".").pop();
  return ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
};

type VorschauInhalt =
  | { art: "laedt" }
  | { art: "pdf"; quelle: string; seiten: number }
  | { art: "text"; text: string }
  | { art: "bild"; url: string }
  | { art: "fehler"; grund: string };

/** Looks up the chosen file across configured Datei-Vaults for note and image previews. */
async function findeVaultDatei(datei: string, pfad: string): Promise<{ vault: string; kennung: string } | null> {
  const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
  for (const v of vaults) {
    const baum = await explorerApi.baum(v.id);
    const fund = baum.dateien.find((d) => d.kennung === datei || d.pfad === pfad);
    if (fund) return { vault: v.id, kennung: fund.kennung };
  }
  return null;
}

/** Shows the actual exercise sheet page, note text, or image inside the prior-knowledge step (VW1983). */
function BlattVorschau({ datei, pfad }: { datei: string; pfad: string }) {
  const [sprache] = useAppSprache();
  const [inhalt, setInhalt] = useState<VorschauInhalt>({ art: "laedt" });
  const ladeFehlerText = uebersetze(
    sprache,
    "Vorschau des Blatts konnte nicht geladen werden.",
    "Could not load sheet preview.",
  );
  useEffect(() => {
    let aus = false;
    setInhalt({ art: "laedt" });
    (async () => {
      if (/\.pdf$/i.test(pfad)) {
        const g = await lektionApi.gliederung(datei, true);
        if (aus) return;
        setInhalt(
          g?.quelle
            ? { art: "pdf", quelle: g.quelle, seiten: g.seiten }
            : { art: "fehler", grund: ladeFehlerText },
        );
        return;
      }
      const fund = await findeVaultDatei(datei, pfad);
      if (aus) return;
      if (!fund) {
        setInhalt({ art: "fehler", grund: ladeFehlerText });
        return;
      }
      if (/\.(png|jpe?g|webp)$/i.test(pfad)) {
        const daten = await explorerApi.lesen(fund.vault, fund.kennung);
        if (aus) return;
        setInhalt({ art: "bild", url: `data:${bildMime(pfad)};base64,${bytesZuBase64(new Uint8Array(daten))}` });
        return;
      }
      const text = await explorerApi.textLesen(fund.vault, fund.kennung);
      if (aus) return;
      if (!text.trim()) {
        setInhalt({
          art: "fehler",
          grund: uebersetze(sprache, "Die Datei enthält keinen lesbaren Text.", "The file contains no readable text."),
        });
        return;
      }
      const zeichen = [...text];
      const auszug = zeichen.length > MAX_VORSCHAU_ZEICHEN ? `${zeichen.slice(0, MAX_VORSCHAU_ZEICHEN).join("")}\n…` : text;
      setInhalt({ art: "text", text: auszug });
    })().catch(() => {
      if (!aus) setInhalt({ art: "fehler", grund: ladeFehlerText });
    });
    return () => {
      aus = true;
    };
  }, [datei, pfad, ladeFehlerText, sprache]);

  if (inhalt.art === "laedt")
    return (
      <p className="gedaempft uebung-vorwissen-hinweis">
        {uebersetze(sprache, "Blatt wird geladen …", "Loading sheet…")}
      </p>
    );
  if (inhalt.art === "fehler") return <p className="gedaempft uebung-vorwissen-hinweis" role="status">{inhalt.grund}</p>;
  if (inhalt.art === "pdf") {
    return (
      <Vorschau
        quelle={inhalt.quelle}
        seiten={inhalt.seiten}
        ab={1}
        breite={BLATT_VORSCHAU_BREITE}
        onFehler={() => setInhalt({ art: "fehler", grund: ladeFehlerText })}
      />
    );
  }
  if (inhalt.art === "bild")
    return (
      <img
        className="uebung-blatt-bild"
        src={inhalt.url}
        alt={uebersetze(sprache, `Vorschau von ${name(pfad)}`, `Preview of ${name(pfad)}`)}
      />
    );
  return (
    <div
      className="uebung-blatt-text"
      aria-label={uebersetze(sprache, `Vorschau von ${name(pfad)}`, `Preview of ${name(pfad)}`)}
    >
      <Text text={inhalt.text} />
    </div>
  );
}

/** "1, 3", "1 und 3" or "9.1, 9.2" (sheet.task) → [1, 3] / [1, 2]: the numbers of the tasks on the sheet. */
export const nummern = (text: string): number[] => [
  ...new Set(
    (text.match(/\d+(?:\.\d+)?/g) ?? [])
      .map((t) => Number(t.includes(".") ? t.split(".")[1] : t))
      .filter((n) => n > 0),
  ),
];

/**
 * The window "Übung starten" (0.7, A7; entwuerfe/v0.7/ablaeufe, "Übung"): pages Blatt, Aufgaben,
 * Start, like the lesson's window. Los reads the sheet and plans tasks and parts (K6) until
 * "Bereit"; Go makes the new whiteboard, its dots big a task, small a part, and starts the first.
 */
export function UebungFenster({ wo, brett = null, schluessel }: { wo: LektionWo; brett?: string | null; schluessel?: string }) {
  const [sprache] = useAppSprache();
  const davorOptionen = sprache === "en" ? DAVOR_EN : DAVOR_DE;
  const rechnenOptionen = sprache === "en" ? RECHNEN_EN : RECHNEN_DE;
  const schreibortOptionen = sprache === "en" ? SCHREIBORT_EN : SCHREIBORT_DE;
  const erklaert = sprache === "en" ? ERKLAERT_EN : ERKLAERT_DE;
  const { geheZu } = useNavigation();
  const [modus, setModus] = useState<"blatt" | "kette">("blatt");
  const [kettenThemen, setKettenThemen] = useState<KettenThema[] | null>(null);
  const [kettenAusAnderen, setKettenAusAnderen] = useState(false);
  const [kettenThema, setKettenThema] = useState<string | null>(null);
  const [startetKette, setStartetKette] = useState(false);
  const wiederWunsch = wo.wieder?.wunsch as Partial<UebungWunsch> | undefined;
  const [cortex, setCortex] = useState<string | null>(wo.cortex ?? wiederWunsch?.cortex ?? null);
  const [liste, setListe] = useState<LektionQuelle[] | null>(null);
  const [ausAllen, setAusAllen] = useState(false);
  const [fachBlaetter, setFachBlaetter] = useState<LektionQuelle[] | null>(null);
  const [fachFehler, setFachFehler] = useState<string | null>(null);
  const [fachVersuch, setFachVersuch] = useState(0);
  const [blatt, setBlatt] = useState<string | null>(wiederWunsch?.blatt ?? wo.datei ?? null);
  const [ursprungBlatt, setUrsprungBlatt] = useState<string | null>(wiederWunsch?.blatt ?? wo.datei ?? null);
  const [skriptWahl, setSkriptWahl] = useState<"erzeugen" | "blatt" | null>(
    wiederWunsch?.erzeugen ? "erzeugen" : null,
  );
  const waehleBlatt = (id: string) => {
    setBlatt(id);
    setSkriptWahl(null);
  };
  const [suche, setSuche] = useState("");
  const [ordnerBaum, setOrdnerBaum] = useState(false);
  const [diese, setDiese] = useState(wiederWunsch?.aufgaben?.length ? wiederWunsch.aufgaben.join(", ") : (wo.aufgabe ?? ""));
  const [theorie, setTheorie] = useState(wiederWunsch?.theorie_zuerst ?? wo.theorie ?? false);
  const [vorwissenText, setVorwissenText] = useState(wiederWunsch?.vorwissen ?? "");
  const [imVorwissen, setImVorwissen] = useState(false);
  const vorwissenRef = useRef<HTMLTextAreaElement>(null);
  const [selbst, setSelbst] = useState(wiederWunsch?.selbst ?? true);
  const still = useStillerModus();
  const [schreibort, setSchreibort] = useState<"papier" | "app">(
    () => wo.schreibort ?? wiederWunsch?.schreibort ?? (localStorage.getItem("uebung.schreibort") === "papier" ? "papier" : "app"),
  );
  const [jetzt, setJetzt] = useState(() => Date.now());
  // T6n: model and thinking level for this exercise only, as the lesson's (MW1).
  const [modell, setModell] = useState<LektionModell | null>(null);
  const { lauf, fehler, setFehler, setWarnung, zu, ablegen, klein, abbrechen, los, go, zeilen, aktionen, verbrauch, gemerkt } = useVorbereiten<UebungWunsch>(
    { ...uebungApi, vorbereiten: (w, k, s, g, a, v, m, l, t) => uebungApi.vorbereiten(w, k, s, g, a, v, modell, m, l, t) },
    "Übung",
    wo.wieder,
    schluessel,
  );
  useEffect(() => {
    let aus = false;
    const startBlatt = wiederWunsch?.blatt ?? wo.datei ?? null;
    setUrsprungBlatt(startBlatt);
    (async () => {
      const a = await lektionApi.start(wo);
      const dateien = a.quellen.length ? a.quellen : await alleDateien();
      if (aus) return;
      setCortex(a.cortex);
      setAusAllen(a.quellen.length === 0);
      setListe(dateien);
      // Started at a sheet, that one; the lesson would tick every source of the Cortex, a sheet is one.
      const gewaehlt = dateien.find((q) => q.gewaehlt)?.datei;
      if (startBlatt && gewaehlt && !dateien.some((q) => q.datei === startBlatt)) {
        setUrsprungBlatt(gewaehlt);
      }
      setBlatt((alt) => {
        if (alt && dateien.some((q) => q.datei === alt)) return alt;
        return gewaehlt ?? alt ?? wo.datei ?? null;
      });
    })().catch((e) => aus || setFehler(String(e)));
    return () => {
      aus = true;
    };
  }, [wo.datei, wo.cortex]);

  useEffect(() => {
    if (modus !== "kette") return;
    let aus = false;
    (async () => {
      let t = await ketteApi.themen(cortex);
      let ausAnderen = false;
      if (!aus && !t.length && cortex?.trim()) {
        // Fallback across all subjects when the current whiteboard's Cortex has no topics (AT1676).
        t = await ketteApi.themen(null);
        ausAnderen = t.length > 0;
      }
      if (aus) return;
      setKettenAusAnderen(ausAnderen);
      setKettenThemen(t);
      setKettenThema((alt) => (alt && t.some((x) => x.thema === alt) ? alt : (t[0]?.thema ?? null)));
    })().catch((e) => aus || setFehler(String(e)));
    return () => {
      aus = true;
    };
  }, [modus, cortex]);

  async function starteKette() {
    if (!kettenThema || startetKette) return;
    setStartetKette(true);
    setFehler(null);
    try {
      await ketteStore.starte(kettenThema, brett);
      geheZu("tutor");
      zu();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setStartetKette(false);
    }
  }

  const anfrage = normalisiere(suche.trim());
  const sichtbar = useMemo(
    () => (liste ?? []).filter((q) => !anfrage || enthaelt(normalisiere(q.pfad), anfrage)),
    [liste, anfrage],
  );
  const hauptordnerLabel = uebersetze(sprache, "Hauptordner", "Root folder");
  const blaetterNachOrdner = useMemo(() => {
    const gruppen = new Map<string, LektionQuelle[]>();
    for (const q of sichtbar) {
      if (q.datei === blatt) continue;
      const i = q.pfad.lastIndexOf("/");
      const ordner = i > 0 ? q.pfad.slice(0, i) : hauptordnerLabel;
      const arr = gruppen.get(ordner) ?? [];
      arr.push(q);
      gruppen.set(ordner, arr);
    }
    return [...gruppen.entries()];
  }, [sichtbar, blatt, hauptordnerLabel]);
  const blattName = liste?.find((q) => q.datei === blatt);
  const keinBlatt = istKeinBlatt(blattName);
  const erzeugen = keinBlatt && skriptWahl === "erzeugen";
  useEffect(() => {
    if (!ausAllen || !keinBlatt || !blatt || skriptWahl !== "blatt") {
      if (!ausAllen || !keinBlatt || !blatt) {
        setFachBlaetter(null);
        setFachFehler(null);
      }
      return;
    }
    let aus = false;
    setFachBlaetter(null);
    setFachFehler(null);
    lektionApi
      .start({ datei: blatt })
      .then((a) => {
        if (aus) return;
        setFachBlaetter(a.quellen.filter(istUebungsdatei));
      })
      .catch((e) => {
        if (aus) return;
        setFachFehler(String(e));
      });
    return () => {
      aus = true;
    };
  }, [ausAllen, keinBlatt, blatt, skriptWahl, fachVersuch]);
  const uebungsblaetter = useMemo(
    () => (ausAllen ? fachBlaetter : (liste ?? []).filter(istUebungsdatei)),
    [ausAllen, fachBlaetter, liste],
  );
  // Template (8. 12.): one field only, empty means all.
  const aufgaben = !erzeugen && diese.trim() ? nummern(diese) : [];
  const gueltig = blatt && blattName && (!keinBlatt || erzeugen) && (erzeugen || !diese.trim() || aufgaben.length > 0);
  const vorwissen = theorie ? vorwissenText.trim() : "";
  const pruefung = (wiederWunsch?.pruefung ?? wo.pruefung) || undefined;
  const pruefungFuerWunsch =
    pruefung && !erzeugen && ursprungBlatt !== null && blatt === ursprungBlatt ? pruefung : undefined;
  const basisWunsch: UebungWunsch | null = gueltig
    ? {
        cortex,
        blatt,
        aufgaben,
        theorie_zuerst: theorie,
        selbst,
        ...(pruefungFuerWunsch ? { pruefung: pruefungFuerWunsch } : {}),
        ...(erzeugen ? { erzeugen: true } : {}),
        ...(schreibort === "papier" ? { schreibort } : {}),
      }
    : null;
  const wunsch: UebungWunsch | null = basisWunsch
    ? { ...basisWunsch, ...(vorwissen ? { vorwissen } : {}) }
    : null;

  const liest = lauf?.art === "liest" || lauf?.art === "go";
  const stilleSek = lauf?.art === "liest" ? Math.max(0, Math.floor((jetzt - lauf.letzteAktivitaet) / 1000)) : 0;
  const haengt = lauf?.art === "liest" && stilleSek >= haengtAb(lauf.pause ?? 0);
  const aktivesModell = (lauf?.art === "liest" ? lauf.modell : null) ?? modell?.modell ?? "";
  // While running, keep the active run's wish; once back in the form (e.g. after an error), edited options win (#1807).
  const wunschLos = lauf ? (gemerkt ?? wunsch) : wunsch;
  const hatSchrittFehler = lauf?.art === "bereit" && zeilen.some((z) => z.stand === "fehler");
  const theorieFehler = !lauf && !!fehler && theorie && /Theorie-Kacheln/i.test(fehler);
  const haupt =
    lauf?.art === "bereit"
      ? {
          text: uebersetze(sprache, "Los", "Start"),
          aus: false,
          tu: () => void go(wunschLos!, lauf.v),
        }
      : lauf?.art === "liest"
        ? // MN1 / FB2986: while it runs, the button explicitly says it continues in the background.
          {
            text: uebersetze(
              sprache,
              "Im Hintergrund weiterlaufen lassen (Minimieren)",
              "Continue in background (Minimize)",
            ),
            aus: false,
            tu: ablegen,
          }
        : !lauf && imVorwissen
          ? {
              text: uebersetze(sprache, "Los", "Start"),
              aus: !wunsch,
              tu: () => {
                setImVorwissen(false);
                void los(wunsch!);
              },
            }
          : !lauf && !fehler && theorie
            ? {
                text: uebersetze(sprache, "Weiter", "Continue"),
                aus: !wunsch,
                tu: () => setImVorwissen(true),
              }
            : {
                text: theorieFehler
                  ? uebersetze(sprache, "Theorie erneut bauen", "Rebuild theory")
                  : fehler
                    ? uebersetze(sprache, "Neu versuchen", "Try again")
                    : uebersetze(sprache, "Los", "Start"),
                aus: liest || !wunschLos,
                tu: () => void los(wunschLos!),
              };

  // NO2: ready, the header's „Los“ does what Go here does.
  // #2708: also without the theory, as „Ohne Theorie starten“ there.
  const losImKopf = lauf?.art === "bereit" ? haupt.tu : null;
  useEffect(() => lektionFenster.setzeStart(schluessel, losImKopf));
  // NO2b / #1807: report stalled preparations to the header error mark too, and wire Retry/Model switch.
  useEffect(() => {
    setWarnung(
      haengt
        ? uebersetze(
            sprache,
            `${modellKurz(aktivesModell, sprache)} antwortet seit ${stilleSek} s nicht.`,
            `${modellKurz(aktivesModell, sprache)} hasn't responded for ${stilleSek} s.`,
          )
        : null,
    );
  }, [haengt, aktivesModell, stilleSek, sprache]);
  useEffect(() => {
    const hatFehler = !!fehler || haengt || hatSchrittFehler;
    lektionFenster.setzeWiederholen(schluessel, hatFehler && wunschLos ? () => { abbrechen(); void los(wunschLos); } : null);
    lektionFenster.setzeModellWechsel(schluessel, hatFehler ? () => { abbrechen(); setFehler(null); lektionFenster.setzeKlein(false, schluessel); } : null);
  });

  const aufgabenText = erzeugen
    ? uebersetze(sprache, "Aufgaben erzeugen", "Generate tasks")
    : aufgaben.length
      ? uebersetze(sprache, `Aufgabe ${aufgaben.join(", ")}`, `Task ${aufgaben.join(", ")}`)
      : uebersetze(sprache, "alle Aufgaben", "all tasks");
  const auswahlText = [blattName ? name(blattName.pfad) : "", aufgabenText].filter(Boolean).join(" · ");
  const zusammen = [
    auswahlText,
    davorOptionen[theorie ? 1 : 0][1],
    rechnenOptionen[selbst ? 0 : 1][1],
    wunschLos?.vorwissen ? uebersetze(sprache, "Vorwissen angegeben", "Prior knowledge provided") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  // Go keeps the lines of the preparation in sight; its own line runs below them.
  const bereit = useRef<LektionVorbereitet | null>(null);
  if (lauf?.art === "bereit") bereit.current = lauf.v;
  else if (lauf?.art !== "go") bereit.current = null;
  const v = lauf?.art === "bereit" ? lauf.v : null;
  const fertig = bereit.current;
  const gefunden = lauf?.art === "liest" ? geplant(lauf.text) : 0;
  const textStand = lauf?.art === "liest" ? lauf.text : "";
  const loesungLaeuft = textStand.includes("```loesung") || textStand.includes('"abschnitte"');
  const loesungZeilen = useMemo(() => (loesungLaeuft ? (textStand.match(/"formel"|"text"/g) ?? []).length : 0), [loesungLaeuft, textStand]);
  const fallbackSchritte = theorie
    ? sprache === "en"
      ? ["Read sheet", "Plan tasks", "Prepare theory"]
      : ["Blatt lesen", "Aufgaben planen", "Theorie vorbereiten"]
    : sprache === "en"
      ? ["Read sheet", "Plan tasks"]
      : ["Blatt lesen", "Aufgaben planen"];
  const fallbackIdx =
    gefunden > 0 || (lauf?.art === "liest" && lauf.gelesen.length > 0) || loesungLaeuft ? 1 : 0;
  const aktiveZeileIdx = zeilen.findIndex((z) => z.stand === "laeuft");
  const offeneZeileIdx = aktiveZeileIdx >= 0 ? aktiveZeileIdx : zeilen.findIndex((z) => z.stand === "offen");
  const schrittIdx = zeilen.length > 0 ? (offeneZeileIdx >= 0 ? offeneZeileIdx : zeilen.length - 1) : fallbackIdx;
  const schrittNr = schrittIdx + 1;
  const schritteGesamt = zeilen.length > 0 ? zeilen.length : fallbackSchritte.length;
  const fertigeSchritte = zeilen.length > 0 ? zeilen.filter((z) => z.stand === "fertig").length : fallbackIdx;
  const fortschrittAnteil = schritteGesamt > 0 ? Math.min(100, Math.round((fertigeSchritte / schritteGesamt) * 100)) : 0;
  const aktiverSchritt =
    zeilen.length > 0 ? zeilen[schrittIdx]?.schritt : (["lesen", "planen", "schreiben"] as const)[fallbackIdx];
  const istTheorieSchritt = aktiverSchritt === "schreiben";
  const startbereitText = uebersetze(sprache, "Startbereit („Los“)", "Ready to start (\"Start\")");
  const danachSchritt =
    zeilen.length > 0
      ? (zeilen[schrittIdx + 1]?.text ?? startbereitText)
      : (fallbackSchritte[schrittIdx + 1] ?? startbereitText);

  useEffect(() => {
    if (lauf?.art !== "liest") return;
    setJetzt(Date.now());
    const uhr = window.setInterval(() => setJetzt(Date.now()), 1000);
    return () => window.clearInterval(uhr);
  }, [lauf?.art]);

  const teile = fertig?.plan.schritte.reduce((n, s) => n + (s.teile?.length ?? 0), 0) ?? 0;

  return (
    <>
      {/* Outside the window so minimizing never stops live probing of theory tiles (UE3 / #1807). */}
      {lauf?.art === "liest" && <ProbeLaeufer />}
      <Dialog
        className="lektion-fenster uebung-fenster"
        label={uebersetze(sprache, "Übung starten", "Start exercise")}
        groesseMerken="uebung"
        onSchliessen={ablegen}
        schliessenBeiEsc={(e) => !(suche && e.target instanceof HTMLInputElement && e.target.type === "search")}
        schliessenBeiSchleier={false}
        versteckt={klein}
        portal
      >
      <header className="lektion-kopf">
        <h2>{uebersetze(sprache, "Übung starten", "Start exercise")}</h2>
        <div className="auswahl uebung-modus" role="group" aria-label={uebersetze(sprache, "Art der Übung", "Exercise type")}>
          <button type="button" aria-pressed={modus === "blatt"} disabled={liest || startetKette} onClick={() => setModus("blatt")}>
            {uebersetze(sprache, "Blatt rechnen", "Solve sheet")}
          </button>
          <button type="button" aria-pressed={modus === "kette"} disabled={liest || startetKette} onClick={() => { setImVorwissen(false); setModus("kette"); }}>
            {uebersetze(sprache, "Thema mit Karten", "Topic with cards")}
          </button>
        </div>
        <button type="button" className="mit-symbol" aria-label={uebersetze(sprache, "Schließen", "Close")} onClick={ablegen}>
          ×
        </button>
      </header>
      <Weg modus={modus} />
      <p className="lektion-erklaert">{erklaert[modus]}</p>
      {modus === "kette" ? (
        <>
          <div className="lektion-rumpf">
            <div className="lektion-seite">
              <p className="lektion-titel">
                {uebersetze(sprache, "Deine Themen auf „muss ich wirklich können“", "Your topics marked \"must really know\"")}
              </p>
              {kettenThemen === null && !fehler && (
                <p className="gedaempft">{uebersetze(sprache, "Themen werden geladen …", "Loading topics…")}</p>
              )}
              {kettenAusAnderen && (
                <p className="gedaempft">
                  {uebersetze(
                    sprache,
                    "In diesem Cortex noch keins – Themen aus anderen Fächern:",
                    "None in this Cortex yet — topics from other subjects:",
                  )}
                </p>
              )}
              {kettenThemen !== null && kettenThemen.length === 0 && (
                <p className="gedaempft">
                  {uebersetze(
                    sprache,
                    "Noch kein Thema da. Stell im Cortex ein Thema auf „muss ich wirklich können“, dann kannst du es hier üben.",
                    "No topic yet. Mark a topic in the Cortex as \"must really know\" to practice it here.",
                  )}
                </p>
              )}
              <ul className="lektion-quellen">
                {(kettenThemen ?? []).map((t) => (
                  <li key={t.thema}>
                    <label className={kettenThema === t.thema ? "kette-thema-zeile gewaehlt" : "kette-thema-zeile"}>
                      <input
                        type="radio"
                        name="KettenThema"
                        checked={kettenThema === t.thema}
                        onChange={() => setKettenThema(t.thema)}
                      />
                      <span className="kette-thema-name">
                        {t.titel}
                        <small>
                          {t.fach} ·{" "}
                          {t.offen === 0
                            ? uebersetze(sprache, "alles geschafft", "all done")
                            : uebersetze(sprache, `${t.offen} fällig`, `${t.offen} due`)}
                        </small>
                      </span>
                      <KettenZeichen stand={t.stand} />
                    </label>
                  </li>
                ))}
              </ul>
              {!brett && <p className="gedaempft">{sprache === "en" ? OHNE_BRETT_EN : OHNE_BRETT}</p>}
              {fehler && (
                <p className="fehler" role="alert">
                  {fehler}
                </p>
              )}
            </div>
          </div>
          <footer className="lektion-fuss">
            <button type="button" onClick={zu}>
              {uebersetze(sprache, "Abbrechen", "Cancel")}
            </button>
            <button
              type="button"
              className="primaer"
              disabled={!kettenThema || !brett || startetKette}
              onClick={() => void starteKette()}
            >
              {uebersetze(sprache, "Runde starten", "Start round")}
            </button>
          </footer>
        </>
      ) : (
        <>
      <div className="lektion-rumpf">
        <div className="lektion-seite">
          {!lauf && imVorwissen ? (
            <div className="uebung-vorwissen" role="region" aria-label={uebersetze(sprache, "Vorwissen-Zwischenschritt", "Prior knowledge step")}>
              <div className="uebung-gewaehlt" aria-label={uebersetze(sprache, "Ausgewählt", "Selected")}>
                <p className="lektion-titel">{uebersetze(sprache, "Aufgabe kurz im Blick", "Quick look at the task")}</p>
                <p className="uebung-gewaehlt-name" title={blattName?.pfad ?? blatt ?? undefined}>
                  {auswahlText || blatt}
                </p>
              </div>
              <div className="uebung-vorwissen-rumpf">
                <div className="uebung-vorwissen-vorschau">
                  {blatt && blattName && <BlattVorschau datei={blatt} pfad={blattName.pfad} />}
                </div>
                <div className="uebung-vorwissen-eingabe">
                  <div className="uebung-vorwissen-kopf">
                    <label className="lektion-titel" htmlFor="uebung-vorwissen-text">
                      {uebersetze(
                        sprache,
                        "Was kennst du schon — und was ist noch unklar?",
                        "What do you already know — and what is still unclear?",
                      )}
                    </label>
                    <FeldDiktat feld={vorwissenRef} wert={vorwissenText} onWert={setVorwissenText} deaktiviert={liest} />
                  </div>
                  <p className="gedaempft uebung-vorwissen-hinweis">
                    {uebersetze(
                      sprache,
                      "Frei sprechen oder kurz schreiben — der Tutor richtet die Theorie-Vorbereitung danach aus.",
                      "Speak freely or write briefly — the tutor tailors the theory preparation accordingly.",
                    )}
                  </p>
                  <textarea
                    id="uebung-vorwissen-text"
                    ref={vorwissenRef}
                    className="uebung-vorwissen-feld"
                    rows={4}
                    aria-label={uebersetze(sprache, "Dein Vorwissen", "Your prior knowledge")}
                    placeholder={uebersetze(
                      sprache,
                      "z. B. Gaußsches Gesetz sitzt, Potential ist noch unklar …",
                      "e.g. Gauss's law is solid, electric potential is still unclear…",
                    )}
                    value={vorwissenText}
                    onChange={(e) => setVorwissenText(e.target.value)}
                    maxLength={2000}
                    autoFocus
                  />
                </div>
              </div>
            </div>
          ) : !lauf && liste === null && !fehler ? (
            <div className="lektion-laden" role="status">
              <span className="dreht" aria-hidden="true" />
              <span>{uebersetze(sprache, "Blätter werden geladen …", "Loading sheets…")}</span>
            </div>
          ) : !lauf && liste === null ? null : !lauf ? (
            <>
              {/* 7. 12.: first what is chosen, plain; changing it is optional and comes below. */}
              {blatt && blattName && (
                <div className="uebung-gewaehlt" aria-label={uebersetze(sprache, "Ausgewählt", "Selected")}>
                  <p className="lektion-titel">{uebersetze(sprache, "Ausgewählt", "Selected")}</p>
                  <p className="uebung-gewaehlt-name" title={blattName.pfad}>
                    {name(blattName.pfad)}
                    <small> {art(blattName.pfad)}</small>
                  </p>
                </div>
              )}
              {keinBlatt && (
                <div className="uebung-skript-wahl" role="region" aria-label={uebersetze(sprache, "Skriptum gewählt", "Script selected")}>
                  <p>
                    {blattName?.dateiart === "skript"
                      ? uebersetze(
                          sprache,
                          "Das ist ein Skriptum — möchtest du passende Übungsaufgaben dazu erzeugen lassen oder ein Übungsblatt aus diesem Fach wählen?",
                          "This is a script — would you like to generate matching practice tasks or choose an exercise sheet from this subject?",
                        )
                      : uebersetze(
                          sprache,
                          "Das ist kein Übungsblatt — möchtest du passende Übungsaufgaben dazu erzeugen lassen oder ein Übungsblatt aus diesem Fach wählen?",
                          "This is not an exercise sheet — would you like to generate matching practice tasks or choose an exercise sheet from this subject?",
                        )}
                  </p>
                  <div className="uebung-skript-knoepfe">
                    <button
                      type="button"
                      className={skriptWahl === "erzeugen" ? "lektion-chip gewaehlt" : "lektion-chip"}
                      aria-pressed={skriptWahl === "erzeugen"}
                      onClick={() => setSkriptWahl("erzeugen")}
                    >
                      {uebersetze(sprache, "Übungsaufgaben dazu erzeugen", "Generate practice tasks")}
                    </button>
                    <button
                      type="button"
                      className={skriptWahl === "blatt" ? "lektion-chip gewaehlt" : "lektion-chip"}
                      aria-pressed={skriptWahl === "blatt"}
                      onClick={() => {
                        setSkriptWahl("blatt");
                        if (fachFehler) setFachVersuch((n) => n + 1);
                      }}
                    >
                      {uebersetze(sprache, "Übungsblatt wählen", "Choose exercise sheet")}
                    </button>
                  </div>
                  {skriptWahl === "blatt" &&
                    (fachFehler ? (
                      <div className="uebung-skript-fehler" role="alert">
                        <p className="fehler">
                          {uebersetze(
                            sprache,
                            `Übungsblätter konnten nicht geladen werden: ${fachFehler}`,
                            `Could not load exercise sheets: ${fachFehler}`,
                          )}
                        </p>
                        <button type="button" onClick={() => setFachVersuch((n) => n + 1)}>
                          {uebersetze(sprache, "Erneut laden", "Reload")}
                        </button>
                      </div>
                    ) : uebungsblaetter === null ? (
                      <p className="gedaempft">{uebersetze(sprache, "Übungsblätter werden gesucht …", "Searching for exercise sheets…")}</p>
                    ) : uebungsblaetter.length > 0 ? (
                      <ul className="lektion-quellen" aria-label={uebersetze(sprache, "Übungsblätter in diesem Fach", "Exercise sheets in this subject")}>
                        {uebungsblaetter.map((q) => (
                          <li key={q.datei}>
                            <button type="button" className="lektion-quelle uebung-skript-blatt" onClick={() => waehleBlatt(q.datei)}>
                              <span title={q.pfad}>{name(q.pfad)}</span>
                              <small>{art(q.pfad)}</small>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="gedaempft">
                        {uebersetze(sprache, "Kein Übungsblatt in diesem Fach gefunden.", "No exercise sheet found in this subject.")}
                      </p>
                    ))}
                </div>
              )}
              <p className="lektion-titel">
                {blatt
                  ? uebersetze(sprache, "Anderes Blatt wählen (optional)", "Choose another sheet (optional)")
                  : cortex
                    ? uebersetze(sprache, `Blatt wählen, in diesem Cortex: ${cortex}`, `Choose sheet, in this Cortex: ${cortex}`)
                    : uebersetze(sprache, "Blatt wählen", "Choose sheet")}
              </p>
              <div className="lektion-suche-zeile">
                <input
                  type="search"
                  className="lektion-suche"
                  placeholder={uebersetze(sprache, "⌕  Blatt suchen", "⌕  Search sheets")}
                  aria-label={uebersetze(sprache, "Blatt suchen", "Search sheets")}
                  autoFocus={!blatt}
                  value={suche}
                  onChange={(e) => setSuche(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && suche) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.nativeEvent.stopPropagation();
                      setSuche("");
                    }
                  }}
                />
                <span className="auswahl" role="group" aria-label={uebersetze(sprache, "Blatt-Ansicht", "Sheet view")}>
                  <button type="button" aria-pressed={!ordnerBaum} onClick={() => setOrdnerBaum(false)}>
                    {uebersetze(sprache, "Liste", "List")}
                  </button>
                  <button type="button" aria-pressed={ordnerBaum} onClick={() => setOrdnerBaum(true)}>
                    {uebersetze(sprache, "Ordnerbaum", "Folder tree")}
                  </button>
                </span>
              </div>
              {liste === null && !fehler && (
                <p className="gedaempft">{uebersetze(sprache, "Blätter werden gesucht …", "Searching for sheets…")}</p>
              )}
              {liste !== null && sichtbar.length === 0 && (
                <p className="gedaempft">
                  {anfrage
                    ? uebersetze(sprache, "Keine passende Datei.", "No matching file.")
                    : uebersetze(sprache, "Kein Blatt gefunden.", "No sheet found.")}
                </p>
              )}
              {ordnerBaum ? (
                <div className="lektion-baum" role="tree" aria-label={uebersetze(sprache, "Blatt-Ordnerbaum", "Sheet folder tree")}>
                  {blaetterNachOrdner.map(([ordner, dateien]) => (
                    <details key={ordner} className="lektion-ordner" open>
                      <summary>
                        <SymbolBild name="ordner" /> {ordner}
                      </summary>
                      <ul className="lektion-quellen">
                        {dateien.map((q) => (
                          <li key={q.datei}>
                            <label className="lektion-quelle">
                              <input type="radio" name="Blatt" checked={false} onChange={() => waehleBlatt(q.datei)} />
                              <span title={q.pfad}>{name(q.pfad)}</span>
                              <small>{art(q.pfad)}</small>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ))}
                </div>
              ) : (
                <ul className="lektion-quellen">
                  {sichtbar
                    .filter((q) => q.datei !== blatt)
                    .map((q) => (
                      <li key={q.datei}>
                        <label className="lektion-quelle">
                          <input type="radio" name="Blatt" checked={false} onChange={() => waehleBlatt(q.datei)} />
                          <span title={q.pfad}>{name(q.pfad)}</span>
                          <small>{art(q.pfad)}</small>
                        </label>
                      </li>
                    ))}
                </ul>
              )}
              {!erzeugen && (
                <>
                  <label className="lektion-titel" htmlFor="uebung-diese">
                    {uebersetze(sprache, "Welche Aufgaben? (leer = alle)", "Which tasks? (empty = all)")}
                  </label>
                  <input
                    id="uebung-diese"
                    type="text"
                    aria-label={uebersetze(sprache, "Nummern der Aufgaben", "Task numbers")}
                    value={diese}
                    placeholder="1, 3"
                    onChange={(e) => setDiese(e.target.value)}
                  />
                </>
              )}
              <Wahl
                titel={uebersetze(sprache, "Theorie davor?", "Theory first?")}
                werte={davorOptionen}
                wert={theorie ? "ja" : "nein"}
                onWahl={(w) => setTheorie(w === "ja")}
              />
              <Wahl
                titel={uebersetze(sprache, "Wer rechnet?", "Who solves?")}
                werte={rechnenOptionen}
                wert={selbst ? "ja" : "nein"}
                onWahl={(w) => setSelbst(w === "ja")}
              />
              <fieldset className="lektion-wahl">
                <Schalter an={still} onWechsel={stillerModus.setze}>
                  {uebersetze(sprache, "Stiller Modus", "Quiet mode")}
                </Schalter>
                {still && (
                  <p className="uebung-still-status" role="status">
                    {uebersetze(sprache, "Stiller Rechen-Modus: Tutor wartet", "Quiet practice mode: tutor waits")}
                  </p>
                )}
              </fieldset>
              <Wahl
                titel={uebersetze(sprache, "Wo schreibst du?", "Where do you write?")}
                werte={schreibortOptionen}
                wert={schreibort}
                onWahl={(w) => {
                  setSchreibort(w);
                  localStorage.setItem("uebung.schreibort", w);
                }}
              />
              <fieldset className="lektion-wahl">
                <LektionModellwahl wert={modell} onWahl={setModell} was="Übung" />
              </fieldset>
            </>
          ) : (
            <>
              <p>{zusammen}</p>
              <ol className="lektion-schritte" role="status" aria-label={uebersetze(sprache, "Vorbereiten", "Preparing")}>
                {/* VH1: the core's fixed steps; the guessed lines only where the core has none. */}
                {zeilen.length > 0 &&
                  zeilen
                    .filter((z) => lauf.art === "liest" || z.stand !== "offen")
                    .map((z) =>
                      z.stand === "fertig" ? (
                        <Schritt key={z.schritt} fertig>
                          {z.text}
                        </Schritt>
                      ) : z.stand === "fehler" ? (
                        <li key={z.schritt} className="lektion-schritt lektion-schritt-warnung" role="alert">
                          <span className="lektion-schritt-zeichen warnung" aria-hidden="true">
                            ⚠
                          </span>
                          <span>{z.text}</span>
                        </li>
                      ) : z.stand === "offen" ? (
                        <li key={z.schritt} className="lektion-schritt uebung-schritt-offen">
                          <span className="lektion-schritt-zeichen" aria-hidden="true">
                            •
                          </span>
                          <span>{z.text}</span>
                        </li>
                      ) : (
                        <Schritt key={z.schritt}>
                          {gefunden && z.schritt === "planen"
                            ? uebersetze(
                                sprache,
                                `${z.text}: ${anzahl(gefunden, sprache)} gefunden …`,
                                `${z.text}: ${anzahl(gefunden, sprache)} found…`,
                              )
                            : `${z.text} …`}
                        </Schritt>
                      ),
                    )}
                {!zeilen.length &&
                  (fertig?.gelesen ?? (lauf.art === "liest" ? lauf.gelesen : [])).map((g) => (
                    <Schritt key={g} fertig>
                      {g}
                    </Schritt>
                  ))}
                {lauf.art === "liest" && !zeilen.length && (
                  <Schritt fertig={gefunden > 0 && loesungLaeuft}>
                    {lauf.aktion
                      ? `${lauf.aktion} …`
                      : gefunden
                        ? uebersetze(
                            sprache,
                            `${anzahl(gefunden, sprache)} gefunden, er plant weiter …`,
                            `${anzahl(gefunden, sprache)} found, planning further…`,
                          )
                        : lauf.gelesen.length
                          ? uebersetze(sprache, "Aufgaben werden erkannt …", "Detecting tasks…")
                          : uebersetze(sprache, "Das Blatt wird gelesen …", "Reading the sheet…")}
                  </Schritt>
                )}
                {lauf.art === "liest" && loesungLaeuft && (
                  <Schritt>
                    {loesungZeilen > 0
                      ? uebersetze(
                          sprache,
                          `Lösungsblatt wird vorgerechnet (${loesungZeilen} Einträge) …`,
                          `Calculating solution sheet (${loesungZeilen} entries)…`,
                        )
                      : uebersetze(sprache, "Lösungsblatt wird vorgerechnet …", "Calculating solution sheet…")}
                  </Schritt>
                )}
                {fertig && (
                  <Schritt fertig>
                    {uebersetze(
                      sprache,
                      `„${fertig.plan.titel}“ geplant: ${anzahl(fertig.plan.schritte.length, sprache)}${teile ? `, ${teile} Teilaufgaben` : ""}`,
                      `"${fertig.plan.titel}" planned: ${anzahl(fertig.plan.schritte.length, sprache)}${teile ? `, ${pl(sprache, teile, "1 Teilaufgabe", `${teile} Teilaufgaben`, "1 subtask", `${teile} subtasks`)}` : ""}`,
                    )}
                  </Schritt>
                )}
                {v &&
                  (zeilen.some((z) => z.stand === "fehler") ? (
                    <li className="lektion-schritt lektion-schritt-warnung" role="alert">
                      <span className="lektion-schritt-zeichen warnung" aria-hidden="true">
                        ⚠
                      </span>
                      <b className="lektion-bereit">
                        {uebersetze(
                          sprache,
                          "Bereit (ohne vorbereitete Theorie-Kacheln).",
                          "Ready (without prepared theory tiles).",
                        )}
                      </b>
                    </li>
                  ) : (
                    <Schritt fertig>
                      <b className="lektion-bereit">{uebersetze(sprache, "Bereit.", "Ready.")}</b>
                    </Schritt>
                  ))}
                {lauf.art === "go" && (
                  <Schritt>{uebersetze(sprache, "Das Whiteboard wird angelegt …", "Creating whiteboard…")}</Schritt>
                )}
              </ol>
              <LiveAktionsListe aktionen={aktionen} laeuft={lauf.art === "liest"} verbrauch={verbrauch} />
              {lauf.art === "liest" && (
                <>
                  <div className="uebung-fortschritt">
                    <span
                      className="lektion-balken anteil"
                      role="progressbar"
                      aria-label={uebersetze(sprache, "Fortschritt der Vorbereitung", "Preparation progress")}
                      aria-valuemin={0}
                      aria-valuemax={schritteGesamt}
                      aria-valuenow={fertigeSchritte}
                      aria-valuetext={uebersetze(
                        sprache,
                        `Schritt ${schrittNr} von ${schritteGesamt}`,
                        `Step ${schrittNr} of ${schritteGesamt}`,
                      )}
                      style={{ "--anteil": `${fortschrittAnteil}%` } as CSSProperties}
                    />
                    <span className="uebung-fortschritt-text">
                      {uebersetze(sprache, `Schritt ${schrittNr}/${schritteGesamt}`, `Step ${schrittNr}/${schritteGesamt}`)}
                    </span>
                  </div>
                  <p className="gedaempft lektion-live">
                    {machtGerade(
                      {
                        was: (
                          lauf.aktion ??
                          (loesungLaeuft
                            ? uebersetze(sprache, "Lösungsblatt rechnen", "Calculating solution sheet")
                            : zeilen[schrittIdx]?.text ?? fallbackSchritte[fallbackIdx])
                        ).replace(/\s*…$/, ""),
                        zeichen: textStand.length,
                        stilleS: stilleSek,
                        modell: modellKurz(aktivesModell, sprache),
                        schrittNr,
                        schritteGesamt,
                        timeoutS: istTheorieSchritt ? THEORIE_STILLE_AB_S : haengtAb(lauf.pause ?? 0),
                        fristArt: istTheorieSchritt ? "timeout" : "hinweis",
                        gesamtMin: istTheorieSchritt ? THEORIE_GESAMT_AB_MIN : undefined,
                        danach: danachSchritt,
                      },
                      sprache,
                    )}
                  </p>
                </>
              )}
              {lauf.art === "liest" && haengt && (
                <div className="lektion-haengt" role="status">
                  <p>
                    {uebersetze(
                      sprache,
                      `${modellKurz(aktivesModell, sprache)} antwortet seit ${stilleSek} s nicht. Läuft noch weiter – du kannst abwarten, es neu versuchen oder ein anderes Modell nehmen.`,
                      `${modellKurz(aktivesModell, sprache)} hasn't responded for ${stilleSek} s. Still running — you can wait, try again, or choose another model.`,
                    )}
                  </p>
                  <div className="lektion-haengt-knoepfe">
                    {wunschLos && (
                      <button type="button" onClick={() => { abbrechen(); void los(wunschLos); }}>
                        {uebersetze(sprache, "Neu versuchen", "Try again")}
                      </button>
                    )}
                    <button type="button" onClick={() => { abbrechen(); setFehler(null); }}>
                      {uebersetze(sprache, "Anderes Modell", "Other model")}
                    </button>
                    <button type="button" onClick={abbrechen}>
                      {uebersetze(sprache, "Abbrechen", "Cancel")}
                    </button>
                  </div>
                </div>
              )}
              {v?.antwort?.warnungen?.map((w) => (
                <p key={w} className="gedaempft" role="status">
                  {w}
                </p>
              ))}
              {lauf.art === "liest" && (
                <p className="lektion-weiter">
                  {uebersetze(
                    sprache,
                    "Läuft weiter, ich sage Bescheid. Mit „Minimieren“ geht das Fenster weg, oben in der Leiste holst du es zurück.",
                    "Still running, I'll let you know. \"Minimize\" hides the window; you can bring it back from the top bar.",
                  )}
                </p>
              )}
            </>
          )}
          {fehler && (
            <p className="fehler" role="alert">
              {fehler}
              {/Budget|Obergrenze|Schlüssel|Verbindung|limit|key|connection/i.test(fehler) && (
                <>
                  {" "}
                  <a className="verweis" href={hashFuer("verbindungen")} onClick={ablegen}>
                    {uebersetze(sprache, "Zu den Verbindungen", "Go to Connections")}
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      </div>
      <footer className="lektion-fuss">
        {!lauf && imVorwissen && (
          <>
            <button type="button" className="lektion-abbrechen" onClick={() => setImVorwissen(false)}>
              {uebersetze(sprache, "Zurück", "Back")}
            </button>
            <button
              type="button"
              disabled={!basisWunsch}
              onClick={() => {
                setImVorwissen(false);
                setVorwissenText("");
                void los(basisWunsch!);
              }}
            >
              {uebersetze(sprache, "Überspringen", "Skip")}
            </button>
          </>
        )}
        {/* The cross only puts the window away while he prepares; this stops or dismisses it. */}
        {(lauf || (fehler && !imVorwissen)) && (
          <button type="button" className="lektion-abbrechen" disabled={lauf?.art === "go"} onClick={lauf?.art === "liest" ? abbrechen : zu}>
            {uebersetze(sprache, "Abbrechen", "Cancel")}
          </button>
        )}
        {lauf?.art === "liest" && wunschLos && !haengt && (
          <button
            type="button"
            title={uebersetze(sprache, "Vorbereitung abbrechen und von vorn starten", "Cancel preparation and start over")}
            onClick={() => { abbrechen(); void los(wunschLos); }}
          >
            {uebersetze(sprache, "Neu starten", "Restart")}
          </button>
        )}
        {hatSchrittFehler && wunschLos && (
          <button type="button" onClick={() => { abbrechen(); void los(wunschLos); }}>
            {uebersetze(sprache, "Theorie erneut bauen", "Rebuild theory")}
          </button>
        )}
        <button type="button" className="primaer" disabled={haupt.aus} onClick={haupt.tu}>
          {haupt.text}
        </button>
      </footer>
        </>
      )}
    </Dialog>
    </>
  );
}
