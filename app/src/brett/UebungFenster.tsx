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
import { ketteApi, ketteStore, OHNE_BRETT, type KettenThema } from "./uebung-kette";
import { haengtAb, machtGerade, modellKurz, THEORIE_GESAMT_AB_MIN, THEORIE_STILLE_AB_S } from "./warten";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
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

const DAVOR: ["nein" | "ja", string][] = [
  ["nein", "▶ Direkt zur Aufgabe"],
  ["ja", "📖 Erst kurz die Theorie dazu"],
];
const RECHNEN: ["ja" | "nein", string][] = [
  ["ja", "✍ Ich rechne, der Tutor hilft"],
  ["nein", "👁 Der Tutor rechnet vor"],
];
const SCHREIBORT: ["papier" | "app", string][] = [
  ["papier", "📄 Auf Papier / Extern (HTML-Lösungsblatt)"],
  ["app", "✍ In der App (A4-Schreibblatt)"],
];

/** What the two kinds of exercise are, in a line under the head. */
const ERKLAERT = {
  blatt: "Du rechnest die Aufgaben eines Blatts, der Tutor begleitet dich.",
  kette: "Ohne Blatt: Du übst ein Thema in drei Stufen, der Tutor stellt die Aufgaben.",
};

/** 7. 12.: the way of each kind as three small pictures with arrows, so it reads at a glance. */
const WEG: Record<"blatt" | "kette", [SymbolName, string][]> = {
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

function Weg({ modus }: { modus: "blatt" | "kette" }) {
  return (
    <ol className="uebung-weg" aria-label="So läuft es">
      {WEG[modus].map(([bild, text]) => (
        <li key={text}>
          <SymbolBild name={bild} groesse={26} />
          <span>{text}</span>
        </li>
      ))}
    </ol>
  );
}

const anzahl = (n: number) => (n === 1 ? "1 Aufgabe" : `${n} Aufgaben`);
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
  const [inhalt, setInhalt] = useState<VorschauInhalt>({ art: "laedt" });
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
            : { art: "fehler", grund: "Vorschau des Blatts konnte nicht geladen werden." },
        );
        return;
      }
      const fund = await findeVaultDatei(datei, pfad);
      if (aus) return;
      if (!fund) {
        setInhalt({ art: "fehler", grund: "Vorschau des Blatts konnte nicht geladen werden." });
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
        setInhalt({ art: "fehler", grund: "Die Datei enthält keinen lesbaren Text." });
        return;
      }
      const zeichen = [...text];
      const auszug = zeichen.length > MAX_VORSCHAU_ZEICHEN ? `${zeichen.slice(0, MAX_VORSCHAU_ZEICHEN).join("")}\n…` : text;
      setInhalt({ art: "text", text: auszug });
    })().catch(() => {
      if (!aus) setInhalt({ art: "fehler", grund: "Vorschau des Blatts konnte nicht geladen werden." });
    });
    return () => {
      aus = true;
    };
  }, [datei, pfad]);

  if (inhalt.art === "laedt") return <p className="gedaempft uebung-vorwissen-hinweis">Blatt wird geladen …</p>;
  if (inhalt.art === "fehler") return <p className="gedaempft uebung-vorwissen-hinweis" role="status">{inhalt.grund}</p>;
  if (inhalt.art === "pdf") {
    return (
      <Vorschau
        quelle={inhalt.quelle}
        seiten={inhalt.seiten}
        ab={1}
        breite={BLATT_VORSCHAU_BREITE}
        onFehler={() => setInhalt({ art: "fehler", grund: "Vorschau des Blatts konnte nicht geladen werden." })}
      />
    );
  }
  if (inhalt.art === "bild") return <img className="uebung-blatt-bild" src={inhalt.url} alt={`Vorschau von ${name(pfad)}`} />;
  return (
    <div className="uebung-blatt-text" aria-label={`Vorschau von ${name(pfad)}`}>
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
  const blaetterNachOrdner = useMemo(() => {
    const gruppen = new Map<string, LektionQuelle[]>();
    for (const q of sichtbar) {
      if (q.datei === blatt) continue;
      const i = q.pfad.lastIndexOf("/");
      const ordner = i > 0 ? q.pfad.slice(0, i) : "Hauptordner";
      const arr = gruppen.get(ordner) ?? [];
      arr.push(q);
      gruppen.set(ordner, arr);
    }
    return [...gruppen.entries()];
  }, [sichtbar, blatt]);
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
          text: "Los",
          aus: false,
          tu: () => void go(wunschLos!, lauf.v),
        }
      : lauf?.art === "liest"
        ? // MN1 / FB2986: while it runs, the button explicitly says it continues in the background.
          { text: "Im Hintergrund weiterlaufen lassen (Minimieren)", aus: false, tu: ablegen }
        : !lauf && imVorwissen
          ? {
              text: "Los",
              aus: !wunsch,
              tu: () => {
                setImVorwissen(false);
                void los(wunsch!);
              },
            }
          : !lauf && !fehler && theorie
            ? {
                text: "Weiter",
                aus: !wunsch,
                tu: () => setImVorwissen(true),
              }
            : { text: theorieFehler ? "Theorie erneut bauen" : fehler ? "Neu versuchen" : "Los", aus: liest || !wunschLos, tu: () => void los(wunschLos!) };

  // NO2: ready, the header's „Los“ does what Go here does.
  // #2708: also without the theory, as „Ohne Theorie starten“ there.
  const losImKopf = lauf?.art === "bereit" ? haupt.tu : null;
  useEffect(() => lektionFenster.setzeStart(schluessel, losImKopf));
  // NO2b / #1807: report stalled preparations to the header error mark too, and wire Retry/Model switch.
  useEffect(() => {
    setWarnung(haengt ? `${modellKurz(aktivesModell)} antwortet seit ${stilleSek} s nicht.` : null);
  }, [haengt, aktivesModell, stilleSek]);
  useEffect(() => {
    const hatFehler = !!fehler || haengt || hatSchrittFehler;
    lektionFenster.setzeWiederholen(schluessel, hatFehler && wunschLos ? () => { abbrechen(); void los(wunschLos); } : null);
    lektionFenster.setzeModellWechsel(schluessel, hatFehler ? () => { abbrechen(); setFehler(null); lektionFenster.setzeKlein(false, schluessel); } : null);
  });

  const aufgabenText = erzeugen ? "Aufgaben erzeugen" : aufgaben.length ? `Aufgabe ${aufgaben.join(", ")}` : "alle Aufgaben";
  const auswahlText = [blattName ? name(blattName.pfad) : "", aufgabenText].filter(Boolean).join(" · ");
  const zusammen = [
    auswahlText,
    DAVOR[theorie ? 1 : 0][1],
    RECHNEN[selbst ? 0 : 1][1],
    wunschLos?.vorwissen ? "Vorwissen angegeben" : "",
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
    ? ["Blatt lesen", "Aufgaben planen", "Theorie vorbereiten"]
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
  const danachSchritt =
    zeilen.length > 0
      ? (zeilen[schrittIdx + 1]?.text ?? "Startbereit („Los“)")
      : (fallbackSchritte[schrittIdx + 1] ?? "Startbereit („Los“)");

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
        label="Übung starten"
        groesseMerken="uebung"
        onSchliessen={ablegen}
        schliessenBeiEsc={(e) => !(suche && e.target instanceof HTMLInputElement && e.target.type === "search")}
        schliessenBeiSchleier={false}
        versteckt={klein}
        portal
      >
      <header className="lektion-kopf">
        <h2>Übung starten</h2>
        <div className="auswahl uebung-modus" role="group" aria-label="Art der Übung">
          <button type="button" aria-pressed={modus === "blatt"} disabled={liest || startetKette} onClick={() => setModus("blatt")}>
            Blatt rechnen
          </button>
          <button type="button" aria-pressed={modus === "kette"} disabled={liest || startetKette} onClick={() => { setImVorwissen(false); setModus("kette"); }}>
            Thema mit Karten
          </button>
        </div>
        <button type="button" className="mit-symbol" aria-label="Schließen" onClick={ablegen}>
          ×
        </button>
      </header>
      <Weg modus={modus} />
      <p className="lektion-erklaert">{ERKLAERT[modus]}</p>
      {modus === "kette" ? (
        <>
          <div className="lektion-rumpf">
            <div className="lektion-seite">
              <p className="lektion-titel">Deine Themen auf „muss ich wirklich können“</p>
              {kettenThemen === null && !fehler && <p className="gedaempft">Themen werden geladen …</p>}
              {kettenAusAnderen && (
                <p className="gedaempft">In diesem Cortex noch keins – Themen aus anderen Fächern:</p>
              )}
              {kettenThemen !== null && kettenThemen.length === 0 && (
                <p className="gedaempft">
                  Noch kein Thema da. Stell im Cortex ein Thema auf „muss ich wirklich können“, dann kannst du es hier üben.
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
                          {t.fach} · {t.offen === 0 ? "alles geschafft" : `${t.offen} fällig`}
                        </small>
                      </span>
                      <KettenZeichen stand={t.stand} />
                    </label>
                  </li>
                ))}
              </ul>
              {!brett && <p className="gedaempft">{OHNE_BRETT}</p>}
              {fehler && (
                <p className="fehler" role="alert">
                  {fehler}
                </p>
              )}
            </div>
          </div>
          <footer className="lektion-fuss">
            <button type="button" onClick={zu}>
              Abbrechen
            </button>
            <button
              type="button"
              className="primaer"
              disabled={!kettenThema || !brett || startetKette}
              onClick={() => void starteKette()}
            >
              Runde starten
            </button>
          </footer>
        </>
      ) : (
        <>
      <div className="lektion-rumpf">
        <div className="lektion-seite">
          {!lauf && imVorwissen ? (
            <div className="uebung-vorwissen" role="region" aria-label="Vorwissen-Zwischenschritt">
              <div className="uebung-gewaehlt" aria-label="Ausgewählt">
                <p className="lektion-titel">Aufgabe kurz im Blick</p>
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
                      Was kennst du schon — und was ist noch unklar?
                    </label>
                    <FeldDiktat feld={vorwissenRef} wert={vorwissenText} onWert={setVorwissenText} deaktiviert={liest} />
                  </div>
                  <p className="gedaempft uebung-vorwissen-hinweis">
                    Frei sprechen oder kurz schreiben — der Tutor richtet die Theorie-Vorbereitung danach aus.
                  </p>
                  <textarea
                    id="uebung-vorwissen-text"
                    ref={vorwissenRef}
                    className="uebung-vorwissen-feld"
                    rows={4}
                    aria-label="Dein Vorwissen"
                    placeholder="z. B. Gaußsches Gesetz sitzt, Potential ist noch unklar …"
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
              <span>Blätter werden geladen …</span>
            </div>
          ) : !lauf && liste === null ? null : !lauf ? (
            <>
              {/* 7. 12.: first what is chosen, plain; changing it is optional and comes below. */}
              {blatt && blattName && (
                <div className="uebung-gewaehlt" aria-label="Ausgewählt">
                  <p className="lektion-titel">Ausgewählt</p>
                  <p className="uebung-gewaehlt-name" title={blattName.pfad}>
                    {name(blattName.pfad)}
                    <small> {art(blattName.pfad)}</small>
                  </p>
                </div>
              )}
              {keinBlatt && (
                <div className="uebung-skript-wahl" role="region" aria-label="Skriptum gewählt">
                  <p>
                    {blattName?.dateiart === "skript"
                      ? "Das ist ein Skriptum — möchtest du passende Übungsaufgaben dazu erzeugen lassen oder ein Übungsblatt aus diesem Fach wählen?"
                      : "Das ist kein Übungsblatt — möchtest du passende Übungsaufgaben dazu erzeugen lassen oder ein Übungsblatt aus diesem Fach wählen?"}
                  </p>
                  <div className="uebung-skript-knoepfe">
                    <button
                      type="button"
                      className={skriptWahl === "erzeugen" ? "lektion-chip gewaehlt" : "lektion-chip"}
                      aria-pressed={skriptWahl === "erzeugen"}
                      onClick={() => setSkriptWahl("erzeugen")}
                    >
                      Übungsaufgaben dazu erzeugen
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
                      Übungsblatt wählen
                    </button>
                  </div>
                  {skriptWahl === "blatt" &&
                    (fachFehler ? (
                      <div className="uebung-skript-fehler" role="alert">
                        <p className="fehler">Übungsblätter konnten nicht geladen werden: {fachFehler}</p>
                        <button type="button" onClick={() => setFachVersuch((n) => n + 1)}>
                          Erneut laden
                        </button>
                      </div>
                    ) : uebungsblaetter === null ? (
                      <p className="gedaempft">Übungsblätter werden gesucht …</p>
                    ) : uebungsblaetter.length > 0 ? (
                      <ul className="lektion-quellen" aria-label="Übungsblätter in diesem Fach">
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
                      <p className="gedaempft">Kein Übungsblatt in diesem Fach gefunden.</p>
                    ))}
                </div>
              )}
              <p className="lektion-titel">
                {blatt ? "Anderes Blatt wählen (optional)" : cortex ? `Blatt wählen, in diesem Cortex: ${cortex}` : "Blatt wählen"}
              </p>
              <div className="lektion-suche-zeile">
                <input
                  type="search"
                  className="lektion-suche"
                  placeholder="⌕  Blatt suchen"
                  aria-label="Blatt suchen"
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
                <span className="auswahl" role="group" aria-label="Blatt-Ansicht">
                  <button type="button" aria-pressed={!ordnerBaum} onClick={() => setOrdnerBaum(false)}>
                    Liste
                  </button>
                  <button type="button" aria-pressed={ordnerBaum} onClick={() => setOrdnerBaum(true)}>
                    Ordnerbaum
                  </button>
                </span>
              </div>
              {liste === null && !fehler && <p className="gedaempft">Blätter werden gesucht …</p>}
              {liste !== null && sichtbar.length === 0 && <p className="gedaempft">{anfrage ? "Keine passende Datei." : "Kein Blatt gefunden."}</p>}
              {ordnerBaum ? (
                <div className="lektion-baum" role="tree" aria-label="Blatt-Ordnerbaum">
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
                    Welche Aufgaben? (leer = alle)
                  </label>
                  <input id="uebung-diese" type="text" aria-label="Nummern der Aufgaben" value={diese} placeholder="1, 3" onChange={(e) => setDiese(e.target.value)} />
                </>
              )}
              <Wahl titel="Theorie davor?" werte={DAVOR} wert={theorie ? "ja" : "nein"} onWahl={(w) => setTheorie(w === "ja")} />
              <Wahl titel="Wer rechnet?" werte={RECHNEN} wert={selbst ? "ja" : "nein"} onWahl={(w) => setSelbst(w === "ja")} />
              <fieldset className="lektion-wahl">
                <Schalter an={still} onWechsel={stillerModus.setze}>
                  Stiller Modus
                </Schalter>
                {still && (
                  <p className="uebung-still-status" role="status">
                    Stiller Rechen-Modus: Tutor wartet
                  </p>
                )}
              </fieldset>
              <Wahl
                titel="Wo schreibst du?"
                werte={SCHREIBORT}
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
              <ol className="lektion-schritte" role="status" aria-label="Vorbereiten">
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
                        <Schritt key={z.schritt}>{gefunden && z.schritt === "planen" ? `${z.text}: ${anzahl(gefunden)} gefunden …` : `${z.text} …`}</Schritt>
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
                        ? `${anzahl(gefunden)} gefunden, er plant weiter …`
                        : lauf.gelesen.length
                          ? "Aufgaben werden erkannt …"
                          : "Das Blatt wird gelesen …"}
                  </Schritt>
                )}
                {lauf.art === "liest" && loesungLaeuft && (
                  <Schritt>
                    {loesungZeilen > 0 ? `Lösungsblatt wird vorgerechnet (${loesungZeilen} Einträge) …` : "Lösungsblatt wird vorgerechnet …"}
                  </Schritt>
                )}
                {fertig && (
                  <Schritt fertig>
                    „{fertig.plan.titel}“ geplant: {anzahl(fertig.plan.schritte.length)}
                    {teile ? `, ${teile} Teilaufgaben` : ""}
                  </Schritt>
                )}
                {v &&
                  (zeilen.some((z) => z.stand === "fehler") ? (
                    <li className="lektion-schritt lektion-schritt-warnung" role="alert">
                      <span className="lektion-schritt-zeichen warnung" aria-hidden="true">
                        ⚠
                      </span>
                      <b className="lektion-bereit">Bereit (ohne vorbereitete Theorie-Kacheln).</b>
                    </li>
                  ) : (
                    <Schritt fertig>
                      <b className="lektion-bereit">Bereit.</b>
                    </Schritt>
                  ))}
                {lauf.art === "go" && <Schritt>Das Whiteboard wird angelegt …</Schritt>}
              </ol>
              <LiveAktionsListe aktionen={aktionen} laeuft={lauf.art === "liest"} verbrauch={verbrauch} />
              {lauf.art === "liest" && (
                <>
                  <div className="uebung-fortschritt">
                    <span
                      className="lektion-balken anteil"
                      role="progressbar"
                      aria-label="Fortschritt der Vorbereitung"
                      aria-valuemin={0}
                      aria-valuemax={schritteGesamt}
                      aria-valuenow={fertigeSchritte}
                      aria-valuetext={`Schritt ${schrittNr} von ${schritteGesamt}`}
                      style={{ "--anteil": `${fortschrittAnteil}%` } as CSSProperties}
                    />
                    <span className="uebung-fortschritt-text">
                      Schritt {schrittNr}/{schritteGesamt}
                    </span>
                  </div>
                  <p className="gedaempft lektion-live">
                    {machtGerade({
                      was: (
                        lauf.aktion ??
                        (loesungLaeuft
                          ? "Lösungsblatt rechnen"
                          : zeilen[schrittIdx]?.text ?? fallbackSchritte[fallbackIdx])
                      ).replace(/\s*…$/, ""),
                      zeichen: textStand.length,
                      stilleS: stilleSek,
                      modell: modellKurz(aktivesModell),
                      schrittNr,
                      schritteGesamt,
                      timeoutS: istTheorieSchritt ? THEORIE_STILLE_AB_S : haengtAb(lauf.pause ?? 0),
                      fristArt: istTheorieSchritt ? "timeout" : "hinweis",
                      gesamtMin: istTheorieSchritt ? THEORIE_GESAMT_AB_MIN : undefined,
                      danach: danachSchritt,
                    })}
                  </p>
                </>
              )}
              {lauf.art === "liest" && haengt && (
                <div className="lektion-haengt" role="status">
                  <p>
                    {modellKurz(aktivesModell)} antwortet seit {stilleSek} s nicht. Läuft noch weiter – du kannst abwarten, es neu versuchen oder ein anderes Modell nehmen.
                  </p>
                  <div className="lektion-haengt-knoepfe">
                    {wunschLos && (
                      <button type="button" onClick={() => { abbrechen(); void los(wunschLos); }}>
                        Neu versuchen
                      </button>
                    )}
                    <button type="button" onClick={() => { abbrechen(); setFehler(null); }}>
                      Anderes Modell
                    </button>
                    <button type="button" onClick={abbrechen}>
                      Abbrechen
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
                <p className="lektion-weiter">Läuft weiter, ich sage Bescheid. Mit „Minimieren“ geht das Fenster weg, oben in der Leiste holst du es zurück.</p>
              )}
            </>
          )}
          {fehler && (
            <p className="fehler" role="alert">
              {fehler}
              {/Budget|Obergrenze|Schlüssel|Verbindung/i.test(fehler) && (
                <>
                  {" "}
                  <a className="verweis" href={hashFuer("verbindungen")} onClick={ablegen}>
                    Zu den Verbindungen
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
              Zurück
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
              Überspringen
            </button>
          </>
        )}
        {/* The cross only puts the window away while he prepares; this stops or dismisses it. */}
        {(lauf || (fehler && !imVorwissen)) && (
          <button type="button" className="lektion-abbrechen" disabled={lauf?.art === "go"} onClick={lauf?.art === "liest" ? abbrechen : zu}>
            Abbrechen
          </button>
        )}
        {lauf?.art === "liest" && wunschLos && !haengt && (
          <button type="button" title="Vorbereitung abbrechen und von vorn starten" onClick={() => { abbrechen(); void los(wunschLos); }}>
            Neu starten
          </button>
        )}
        {hatSchrittFehler && wunschLos && (
          <button type="button" onClick={() => { abbrechen(); void los(wunschLos); }}>
            Theorie erneut bauen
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
