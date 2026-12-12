import { useEffect, useMemo, useRef, useState } from "react";
import { lektionApi, lektionFenster, type LektionVorbereitet, type LektionWo } from "./lektion";
import { alleDateien, art, geplant, name, Schritt, useVorbereiten, Wahl } from "./LektionFenster";
import { Text } from "./karten";
import { ProbeLaeufer } from "./kacheln/Erklaer";
import { KettenZeichen } from "./KettenZeichen";
import { uebungApi } from "./uebung";
import { ketteApi, ketteStore, OHNE_BRETT, type KettenThema } from "./uebung-kette";
import { haengtAb, machtGerade, modellKurz } from "./warten";
import { Dialog } from "../design/Dialog";
import { hashFuer } from "../einstellungen/seiten";
import { useNavigation } from "../layout/navigation";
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

/** "1, 3", "1 und 3" or "9.1, 9.2" (sheet.task) → [1, 3] / [1, 2]: the numbers of the tasks on the sheet. */
export const nummern = (text: string): number[] => [
  ...new Set(
    (text.match(/\d+(?:\.\d+)?/g) ?? [])
      .map((t) => Number(t.includes(".") ? t.split(".")[1] : t))
      .filter((n) => n > 0),
  ),
];

const WEISS_NICHT = "weiss_nicht";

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
  const [blatt, setBlatt] = useState<string | null>(wiederWunsch?.blatt ?? wo.datei ?? null);
  const [suche, setSuche] = useState("");
  const [diese, setDiese] = useState(wiederWunsch?.aufgaben?.length ? wiederWunsch.aufgaben.join(", ") : (wo.aufgabe ?? ""));
  const [theorie, setTheorie] = useState(wiederWunsch?.theorie_zuerst ?? wo.theorie ?? false);
  const [selbst, setSelbst] = useState(wiederWunsch?.selbst ?? true);
  const [weg, setWeg] = useState(false);
  const [jetzt, setJetzt] = useState(() => Date.now());
  // T6n: model and thinking level for this exercise only, as the lesson's (MW1).
  const [modell, setModell] = useState<LektionModell | null>(null);
  const { lauf, setLauf, fehler, setFehler, setWarnung, zu, ablegen, klein, abbrechen, los, go, zeilen, gemerkt } = useVorbereiten<UebungWunsch>(
    { ...uebungApi, vorbereiten: (w, k, s, g, a, v, m) => uebungApi.vorbereiten(w, k, s, g, a, v, modell, m) },
    "Übung",
    wo.wieder,
    schluessel,
  );
  useEffect(() => {
    let aus = false;
    (async () => {
      const a = await lektionApi.start(wo);
      const dateien = a.quellen.length ? a.quellen : await alleDateien();
      if (aus) return;
      setCortex(a.cortex);
      setListe(dateien);
      // Started at a sheet, that one; the lesson would tick every source of the Cortex, a sheet is one.
      setBlatt((alt) => alt ?? wo.datei ?? null);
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

  const anfrage = suche.trim().toLowerCase();
  const sichtbar = useMemo(() => (liste ?? []).filter((q) => !anfrage || q.pfad.toLowerCase().includes(anfrage)), [liste, anfrage]);
  // Template (8. 12.): one field only, empty means all.
  const aufgaben = diese.trim() ? nummern(diese) : [];
  const gueltig = blatt && (!diese.trim() || aufgaben.length > 0);
  const wunsch: UebungWunsch | null = gueltig ? { cortex, blatt, aufgaben, theorie_zuerst: theorie, selbst } : null;
  const blattName = liste?.find((q) => q.datei === blatt);

  const liest = lauf?.art === "liest" || lauf?.art === "go";
  const stilleSek = lauf?.art === "liest" ? Math.max(0, Math.floor((jetzt - lauf.letzteAktivitaet) / 1000)) : 0;
  const haengt = lauf?.art === "liest" && stilleSek >= haengtAb(lauf.pause ?? 0);
  const aktivesModell = (lauf?.art === "liest" ? lauf.modell : null) ?? modell?.modell ?? "";
  // While running, keep the active run's wish; once back in the form (e.g. after an error), edited options win (#1807).
  const wunschLos = lauf ? (gemerkt ?? wunsch) : wunsch;
  const haupt =
    lauf?.art === "bereit"
      ? {
          text: "Go",
          aus: false,
          tu: () =>
            void go(wunschLos!, {
              ...lauf.v,
              plan: {
                ...lauf.v.plan,
                fragen: lauf.v.plan.fragen?.map(({ gewaehlt: g, weiss_nicht: wn, ...f }) =>
                  weg ? f : wn ? { ...f, weiss_nicht: true } : g !== undefined ? { ...f, gewaehlt: g } : f,
                ),
              },
            }),
        }
      : lauf?.art === "liest"
        ? // MN1: while it runs, the button says it may go into the background.
          { text: "Minimieren", aus: false, tu: ablegen }
        : { text: "Los", aus: liest || !wunschLos, tu: () => { setWeg(false); void los(wunschLos!); } };

  // NO2: ready, the header's „Los“ does what Go here does.
  const losImKopf = lauf?.art === "bereit" ? haupt.tu : null;
  useEffect(() => lektionFenster.setzeStart(schluessel, losImKopf));
  // NO2b / #1807: report stalled preparations to the header error mark too, and wire Retry/Model switch.
  useEffect(() => {
    setWarnung(haengt ? `${modellKurz(aktivesModell)} antwortet seit ${stilleSek} s nicht.` : null);
  }, [haengt, aktivesModell, stilleSek]);
  useEffect(() => {
    const hatFehler = !!fehler || haengt;
    lektionFenster.setzeWiederholen(schluessel, hatFehler && wunschLos ? () => { abbrechen(); void los(wunschLos); } : null);
    lektionFenster.setzeModellWechsel(schluessel, hatFehler ? () => { abbrechen(); setFehler(null); lektionFenster.setzeKlein(false, schluessel); } : null);
  });

  const zusammen = [
    blattName ? name(blattName.pfad) : "",
    aufgaben.length ? `Aufgabe ${aufgaben.join(", ")}` : "alle Aufgaben",
    DAVOR[theorie ? 1 : 0][1],
    RECHNEN[selbst ? 0 : 1][1],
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
  const fragenGefunden = useMemo(() => (textStand.match(/^F\d+\s*:/gm) ?? []).length, [textStand]);
  const loesungLaeuft = textStand.includes("```loesung") || textStand.includes('"abschnitte"');
  const loesungZeilen = useMemo(() => (loesungLaeuft ? (textStand.match(/"formel"|"text"/g) ?? []).length : 0), [loesungLaeuft, textStand]);

  useEffect(() => {
    if (lauf?.art !== "liest") return;
    setJetzt(Date.now());
    const uhr = window.setInterval(() => setJetzt(Date.now()), 1000);
    return () => window.clearInterval(uhr);
  }, [lauf?.art]);

  const teile = fertig?.plan.schritte.reduce((n, s) => n + (s.teile?.length ?? 0), 0) ?? 0;
  const fragen = v?.plan.fragen ?? [];
  const waehle = (i: number, w: string) =>
    v &&
    fragen[i].gewaehlt === undefined &&
    !fragen[i].weiss_nicht &&
    setLauf({
      art: "bereit",
      v: {
        ...v,
        plan: {
          ...v.plan,
          fragen: fragen.map((f, j) =>
            j !== i ? f : w === WEISS_NICHT ? { ...f, weiss_nicht: true } : { ...f, gewaehlt: Number(w) },
          ),
        },
      },
    });

  return (
    <>
      {/* Outside the window so minimizing never stops live probing of theory tiles (UE3 / #1807). */}
      {lauf?.art === "liest" && <ProbeLaeufer />}
      <Dialog className="lektion-fenster" label="Übung starten" groesseMerken="uebung" onSchliessen={ablegen} versteckt={klein} portal>
      <header className="lektion-kopf">
        <h2>Übung starten</h2>
        <div className="auswahl uebung-modus" role="group" aria-label="Art der Übung">
          <button type="button" aria-pressed={modus === "blatt"} disabled={liest || startetKette} onClick={() => setModus("blatt")}>
            Blatt rechnen
          </button>
          <button type="button" aria-pressed={modus === "kette"} disabled={liest || startetKette} onClick={() => setModus("kette")}>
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
          {!lauf ? (
            <>
              {/* 7. 12.: first what is chosen, plain; changing it is optional and comes below. */}
              {blatt && (
                <div className="uebung-gewaehlt" aria-label="Ausgewählt">
                  <p className="lektion-titel">Ausgewählt</p>
                  <p className="uebung-gewaehlt-name" title={blattName?.pfad ?? blatt}>
                    {blattName ? name(blattName.pfad) : blatt}
                    {blattName && <small> {art(blattName.pfad)}</small>}
                  </p>
                </div>
              )}
              <p className="lektion-titel">
                {blatt ? "Anderes Blatt wählen (optional)" : cortex ? `Blatt wählen, in diesem Cortex: ${cortex}` : "Blatt wählen"}
              </p>
              <input
                type="search"
                className="lektion-suche"
                placeholder="⌕  Blatt suchen"
                aria-label="Blatt suchen"
                autoFocus={!blatt}
                value={suche}
                onChange={(e) => setSuche(e.target.value)}
              />
              {liste === null && !fehler && <p className="gedaempft">Blätter werden gesucht …</p>}
              {liste !== null && sichtbar.length === 0 && <p className="gedaempft">{anfrage ? "Keine passende Datei." : "Kein Blatt gefunden."}</p>}
              <ul className="lektion-quellen">
                {sichtbar
                  .filter((q) => q.datei !== blatt)
                  .map((q) => (
                    <li key={q.datei}>
                      <label className="lektion-quelle">
                        <input type="radio" name="Blatt" checked={false} onChange={() => setBlatt(q.datei)} />
                        <span title={q.pfad}>{name(q.pfad)}</span>
                        <small>{art(q.pfad)}</small>
                      </label>
                    </li>
                  ))}
              </ul>
              <label className="lektion-titel" htmlFor="uebung-diese">
                Welche Aufgaben? (leer = alle)
              </label>
              <input id="uebung-diese" type="text" aria-label="Nummern der Aufgaben" value={diese} placeholder="1, 3" onChange={(e) => setDiese(e.target.value)} />
              <Wahl titel="Theorie davor?" werte={DAVOR} wert={theorie ? "ja" : "nein"} onWahl={(w) => setTheorie(w === "ja")} />
              <Wahl titel="Wer rechnet?" werte={RECHNEN} wert={selbst ? "ja" : "nein"} onWahl={(w) => setSelbst(w === "ja")} />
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
                    .filter((z) => z.stand !== "offen")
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
                  <Schritt fertig={gefunden > 0 && (fragenGefunden > 0 || loesungLaeuft)}>
                    {lauf.aktion
                      ? `${lauf.aktion} …`
                      : gefunden
                        ? `${anzahl(gefunden)} gefunden, er plant weiter …`
                        : lauf.gelesen.length
                          ? "Aufgaben werden erkannt …"
                          : "Das Blatt wird gelesen …"}
                  </Schritt>
                )}
                {lauf.art === "liest" && gefunden > 0 && (
                  <Schritt fertig={fragenGefunden > 0 && loesungLaeuft}>
                    {fragenGefunden > 0 ? `${fragenGefunden} Vorwissen-Fragen vorbereitet` : "Vorwissen-Fragen & Hinweise werden geplant …"}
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
              {lauf.art === "liest" && (
                <p className="gedaempft lektion-live">
                  {machtGerade({
                    was: lauf.aktion ?? (loesungLaeuft ? "Lösungsblatt rechnen" : gefunden ? "Aufgaben planen" : "Blatt lesen"),
                    zeichen: textStand.length,
                    stilleS: stilleSek,
                    modell: modellKurz(aktivesModell),
                  })}
                </p>
              )}
              {v?.antwort?.warnungen?.map((w) => (
                <p key={w} className="gedaempft" role="status">
                  {w}
                </p>
              ))}
              {v && fragen.length > 0 && !weg && (
                <div className="lektion-fragen">
                  <p className="lektion-titel">Vorwissen-Fragen: Was sitzt, wird kürzer.</p>
                  {fragen.map((f, i) => (
                    <div key={i}>
                      <Wahl
                        titel={f.text}
                        name={`uebung-frage-${i}`}
                        werte={[...f.optionen.map((o, j): [string, string] => [String(j), o]), [WEISS_NICHT, "Weiß ich nicht mehr"]]}
                        wert={f.weiss_nicht ? WEISS_NICHT : String(f.gewaehlt ?? "")}
                        onWahl={(w) => waehle(i, w)}
                      />
                      {(f.gewaehlt !== undefined || f.weiss_nicht) && (
                        <p className="gedaempft">
                          {f.weiss_nicht ? (
                            <>
                              Richtig ist: <Text text={f.optionen[f.richtig]} />
                            </>
                          ) : f.gewaehlt === f.richtig ? (
                            "✓ Stimmt."
                          ) : (
                            <>
                              ✗ Richtig ist: <Text text={f.optionen[f.richtig]} />
                            </>
                          )}
                        </p>
                      )}
                    </div>
                  ))}
                  <button type="button" onClick={() => setWeg(true)}>
                    Überspringen
                  </button>
                </div>
              )}
              {v && fragen.length > 0 && weg && <p className="gedaempft">Fragen übersprungen.</p>}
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
        {/* The cross only puts the window away while he prepares; this stops or dismisses it. */}
        {(lauf || fehler) && (
          <button type="button" className="lektion-abbrechen" disabled={lauf?.art === "go"} onClick={lauf?.art === "liest" ? abbrechen : zu}>
            Abbrechen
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
